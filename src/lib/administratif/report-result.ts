/**
 * Résultat écrit dans un rapport de contrôle (audit 360°, chantier 06, tour 223). Un rapport qui relève des défauts, déposé dans
 * Documents, était « À jour » au registre comme les autres. Seuls les défauts sont proposés, et la personne confirme : « conforme »
 * n'est jamais supposé, un rapport mal lu rassurerait à tort.
 */
import type { ResultCode } from "@/lib/admin/safety";
import { plain } from "./read-document";

const DEFECT = "(?:non.?conformites?|observations?|anomalies?|reserves?|defauts?|ecarts?|remarques?)";
/** État d'un appareil : un défaut même quand le mot n'est pas écrit. */
const BROKEN = "(?:hors service|hs|hors d'usage|manquante?s?|inaccessibles?|non accessibles?|perimee?s?|fuites?)";
const ANY = `(?:${DEFECT}|${BROKEN})`;
const FIXED = "(?:levee?s?|corrigee?s?|reparee?s?|soldee?s?)";
/** Mots d'un constat, juste avant sa réponse (« Goupille absente : non ») ou sa réparation (« Joint défectueux remplacé ce jour »). */
const FOUND =
  "(?:(?:hs|hors service|hors d'usage|danger (?:grave|immediat)(?: (?:et|ou) (?:grave|immediat))?|non etanche|(?:manquant|inaccessible|perime|incomplet|impossible|partiel|absent|casse|arrache|deteriore|dechire|defectueu[xs]|depasse|encombre|obstrue|bloque|condamne|entrave|verrouille|encrasse|decharge|vide|eteint|insuffisant|allume|use)e?s?|dangereu(?:x|ses?)))";
/** « Aucune anomalie constatée », « observations : néant » : le contraire d'un défaut. */
const NOTHING = [
  new RegExp(
    `\\b(?:(?:aucune?s?|sans|pas de|absence de|ni|zero|0) |(?:pas|absence) d')(?:[a-z]+ ){0,2}${ANY}(?: ni (?:[a-z]+ )?${ANY})*(?: [a-z]+){0,2}`,
    "g",
  ),
  new RegExp(`\\b${ANY}(?: [a-z]+){0,2} ?[:=] ?(?:neant|aucune?s?|non(?!.?conform)|sans objet|ras|0)\\b`, "g"),
  new RegExp(`\\b${FOUND} ?[:?] ?(?:non|neant|aucune?s?|ras|sans objet|0)\\b(?!.?conform)`, "g"),
  new RegExp(
    `\\b${FOUND}(?:,? (?!non |pas |etre |a )[a-z]+)?,? (?:remplace|change|repare|corrige|refait|recharge|nettoye|debouche|degage|remis|ajoute|pose|installe)e?s?\\b`,
    "g",
  ),
  // « Ne présente aucun danger grave ou immédiat », « appareil non dangereux » : la phrase d'un bon rapport (C06-482).
  /\b(?:aucune?s?|pas (?:de |d'|un )?|sans|absence de|ni|nul|zero)(?: ?[a-z]+)? ?dangers?\b(?: [a-z]+)?(?: (?:ou|et|ni) [a-z]+)?/g,
  /\b(?:non|pas|nullement|aucunement) dangereu(?:x|ses?)\b/g,
  /\bvoyants?(?: (?:de|du|d'))? ?(?:defaut|alarme|derangement)s? ne s'allume(?:nt)? (?:pas|plus)\b/g,
  /\bpas de non.?conforme/g,
  /\bn(?:e |')(?:est|sont) pas non.?conformes?\b/g,
  /\bni (?:[a-z']+ ){1,3}ni (?:[a-z']+ ){0,3}non.?conformes?\b/g,
  // « Réserves levées », « anomalies corrigées » : le défaut n'existe plus.
  new RegExp(`\\b(?:avec )?${DEFECT} (?:(?!etre |doivent |doit |devront |non |pas )[a-z]+ ){0,4}${FIXED}\\b`, "g"),
];
/** Consigne imprimée sur tous les rapports : « En cas d'anomalie constatée, prévenir », « Toute anomalie doit être signalée ». */
const RULE = [
  // Un travail fait ou prévu, pas un constat : « Remplacement des filtres encrassés ».
  new RegExp(
    `\\b(?:remplacement|nettoyage|controle|verification|remplissage|recharge|depose|reparation) (?:de |du |des |d')(?:la |l'|les )?[a-z]+(?: [a-z]+)? ${FOUND}\\b`,
    "g",
  ),
  /\b(?:tout|toute|tous|toutes|chaque)(?: les)? [a-z]+ dangereu(?:x|ses?)\b/g,
  new RegExp(
    `\\b(?:en cas (?:de |d')|si (?:une? |des |l'|la |le |les )?|toute? |chaque |eventuelles? )(?:[a-z]+ ){0,1}${ANY}(?: [a-z]+){0,3}`,
    "g",
  ),
  /\b(?:mise?|mettre|remise?) hors (?:service|d'usage)\b/g,
  /\b[a-z]+ non.?conformes? (?:doit|doivent|devra|devront|sera|seront|est a|sont a)\b/g,
];
/** Légende ou cases d'un formulaire : « Conforme / Non conforme », « NC : non conforme ». Et la formule « sous réserve de ». */
const FORM = [
  /\bconformes?\b[^a-z0-9]{0,12}(?:ou )?[^a-z0-9]{0,6}(?:nc ?[:=] ?)?non.?conformes?\b/g,
  /\bnc ?[:=-] ?non.?conformes?\b/g,
  /\bhs ?[:=-] ?hors (?:service|d'usage)\b/g,
  /\b(?:non.?|in)?satisfaisante?s?\b ?(?:\/|ou|☐|□) ?(?:non.?|in)?satisfaisante?s?\b/g,
  /\betanches?\b ?(?:\/|ou|☐|□) ?non etanches?\b/g,
  /\b(?:bon|moyen|mauvais)\b(?: ?(?:\/|,|ou|☐|□) ?(?:bon|moyen|mauvais|hs)\b)+/g,
  /\bsous (?:toute )?reserves? (?:de|du|des|d'|que|qu')/g,
];
const BOX = "([☐□☒☑✓✔✗✘]|\\[ ?x? ?\\]|\\( ?x? ?\\))";
const PAIR = new RegExp(`${BOX}? ?\\bconformes? ?${BOX}? ?[/|,;-]? ?${BOX}? ?non.?conformes?\\b ?${BOX}?`, "g");
const REVERSED = new RegExp(`${BOX}? ?\\bnon.?conformes? ?${BOX}? ?[/|,;-]? ?${BOX}? ?conformes?\\b ?${BOX}?`, "g");
const ticked = (box: string | undefined) => !!box && /[☒☑✓✔✗✘x]/.test(box);
/**
 * Case « Non conforme » cochée. Devant le premier mot, les cases précèdent leur mot ; sinon elles le suivent (CA06-05 : la paire
 * entière était effacée comme une légende).
 */
function boxFailed(text: string): boolean {
  for (const [, first, a, b, last] of text.matchAll(PAIR)) if (ticked(first ? (a ?? b) : (last ?? b))) return true;
  for (const [, first, a, b, last] of text.matchAll(REVERSED))
    if (first ? ticked(first) : last || b ? ticked(a) : false) return true;
  return false;
}
/** Même lecture pour « favorable, défavorable » et « Anomalies : oui, non » : le côté du défaut coché, l'autre non. */
const tickedSide = (label: string, good: string, bad: string) => [
  new RegExp(`${label}${BOX} ?${good} ?[/|,;-]? ?${BOX} ?${bad}\\b`),
  new RegExp(`${label}${good} ?${BOX} ?[/|,;-]? ?${bad} ?${BOX}`),
  new RegExp(`${label}${BOX} ?${bad} ?[/|,;-]? ?${BOX} ?${good}\\b`),
  new RegExp(`${label}${bad} ?${BOX} ?[/|,;-]? ?${good} ?${BOX}`),
];
function badSide(text: string, label: string, good: string, bad: string): boolean {
  return tickedSide(label, good, bad).some((p, i) => {
    const m = text.match(p);
    if (!m) return false;
    const [g, b] = i < 2 ? [m[1], m[2]] : [m[2], m[1]];
    return ticked(b) && !ticked(g);
  });
}

/** Début d'une consigne ou d'une négation : ce qui suit n'est pas un constat. */
const NOT_SEEN = "(?<!\\b(?:si|lorsque?|quand|aucune?|sans|pas|en cas|risque)\\b[^.;\\n]{0,30})";
const FAILED = [
  /\b(?:resultats?|fonctionnement|essais?|tests?|etat) (?:non.?|in)satisfaisante?s?\b/,
  // Mot du résultat, sans « non conforme » (C06-479).
  /\b(?:resultats?|etat(?: general)?|conclusion|appreciation|fonctionnement|controle|essais?|tests?) ?(?::|est|sont|juges?|juge) ?(?:insatisfaisant|non.?satisfaisant|mauvais|nc\b|ko\b)/,
  /\binstallations? (?:[a-z]+ ){0,2}a mettre en conformite\b/,
  /\bmises? en conformite (?:[a-z]+ ){0,2}(?:necessaire|obligatoire|requise|a (?:prevoir|realiser|faire|effectuer))s?\b(?! (?:effectue|realise|faite|terminee|achevee))/,
  new RegExp(
    `${NOT_SEEN}\\b(?:installation|appareil|equipement|situation|materiel)s? (?:[a-z]+ )?dangereu(?:x|ses?)\\b`,
  ),
  /\b(?:est|sont|jugee?s?|declaree?s?|resultat|conclusion|avis|installations?|equipements?|materiels?|hotte|conduits?|etat)(?: :)? (?:[a-z]+ )?non.?conformes?\b/,
  /\b(?:ne |n' ?)(?:sont|est|soit) (?:donc )?pas conformes?\b/,
  /\bavis (?:[a-z]+ )?defavorable\b/,
  /\bdanger grave\b|\bdanger immediat\b/,
  /\b(?:presente|constitue)(?:nt)? un (?:reel |serieux )?danger\b/,
  /(?<!\bne )\bpeu(?:t|vent) entrainer des risques d'(?:incendie|explosion)/,
];
const NOTED = [
  /\b(?:anomalies?|reserves?|observations?|defauts?|non.?conformites?)(?: [a-z]+)? ?: ?oui\b(?! ?(?:\/|ou |☐|□|non))/,
  /\b(?:nombre|nb|total) (?:de )?nc ?:? ?[1-9]/,
  // Constats courants, sans le mot « anomalie » (C06-479).
  new RegExp(`${NOT_SEEN}\\bnon etanches?\\b`),
  new RegExp(`${NOT_SEEN}\\b(?:extincteurs?|cartouches?)(?: n ?[°o]? ?\\d+)? (?:est |sont )?vides?\\b`),
  new RegExp(
    `${NOT_SEEN}\\bblocs?(?: de| d'eclairage de)? secours (?:n ?[°o]? ?\\d+ )?(?:est |sont |reste )?eteints?\\b(?! (?:en presence|si|quand|hors))`,
  ),
  new RegExp(
    `${NOT_SEEN}\\b(?:hotte|conduit|gaine|filtre|moteur|ventilateur|caisson)s? (?:est |sont )?(?:tres |fortement |encore |partiellement )?(?:encrasse|obstrue|bouche)e?s?\\b(?! avant)`,
  ),
  new RegExp(
    `${NOT_SEEN}\\b(?:nettoyage|degraissage|ramonage|controle|verification|essai) (?:(?!non |pas |jamais )[a-z]+ )?(?:incomplet|impossible|partiel|non (?:realise|effectue|fait))e?\\b(?! (?:inclus|annuel|mensuel|trimestriel|semestriel|prevu|au contrat|possible|sans|si|en cas))`,
  ),
  new RegExp(
    `${NOT_SEEN}\\b(?:nettoyage|degraissage|ramonage|reglage|etancheite|fixation|plombage|calfeutrement|raccordement) a (?:refaire|reprendre|revoir)\\b(?! ?[:=☐□]| (?:en|avant|le|dans|tous|toutes|chaque|pour|si|au)\\b)`,
  ),
  new RegExp(`${NOT_SEEN}\\bpression (?:[a-z]+ )?(?:insuffisante|nulle|trop (?:basse|faible|elevee))\\b`),
  new RegExp(
    `${NOT_SEEN}\\bextincteurs?\\b[^.,;:\\n]{0,20}(?<!\\b(?:a|de|en|la|une)) decharges?\\b(?! (?:de|d'|electri))`,
  ),
  new RegExp(
    `${NOT_SEEN}\\b(?:goupille|plombage|trappe(?: d'acces| de visite)?|percuteur|notice|plaque|signalisation|etiquette|grille|filtre|joint|capot)s? (?:(?!non |pas |jamais )[a-z]+ )?(?:absent|casse|arrache|deteriore|dechire|defectueux|defectueuse)e?s?\\b`,
  ),
  new RegExp(`${NOT_SEEN}\\b(?:date (?:de |limite )(?:de )?)?(?:validite|peremption|utilisation) (?:est )?depassee\\b`),
  new RegExp(
    `${NOT_SEEN}\\b(?:issues?|sorties?|degagements?|acces|circulations?)(?: de secours)? (?:(?!non |pas |jamais )[a-z]+ )?(?:encombre|obstrue|bloque|condamne|entrave|verrouille)e?s?\\b`,
  ),
  new RegExp(
    `${NOT_SEEN}\\bvoyants?(?: de)? (?:defaut|alarme|batterie|derangement)s? (?:est |sont |reste )?allumee?s?\\b`,
  ),
  /\bavec (?:[a-z]+ )?reserves?\b/,
  /\breserves? (?:a lever|emises?|suivantes?|formulees?)\b/,
  /\b(?:non.?conformites?|observations?|anomalies?|defauts?|ecarts?|fuites?(?: de [a-z]+)?) (?:[a-z]+ )?(?:constatee?s?|relevee?s?|detectee?s?|a lever|a corriger|suivantes?|signalee?s?)\b/,
  /\b(?:[1-9]\d?|une|deux|trois|quatre|cinq|plusieurs) (?:non.?conformites?|observations?|anomalies?|defauts?|reserves?)\b/,
  // « Observation n° 1 : absence de liaison », « Anomalie : flexible périmé ».
  new RegExp(`\\b${DEFECT} ?(?:n ?[°o] ?)?[1-9]\\d? ?[:.-] ?[a-z]`),
  /\b(?:non.?conformites?|anomalies?|defauts?|reserves?) ?: ?(?!oui|date|nom|signature|visa|voir)[a-z0-9]/,
  new RegExp(`\\b${DEFECT} (?:[a-z]+ )?n' ?(?:ont|a|est|sont) (?:toujours |encore )?pas (?:ete |encore )*${FIXED}\\b`),
  // « À réviser en 2030 » est une date prévue, pas un défaut.
  /\bextincteurs?\b[^.;\n]{0,30}\ba (?:remplacer|reformer|recharger|reviser(?! (?:en|avant|le|pour)\b))/,
  // CA06, contre-audit des tours 225 à 228 : sept constats courants restaient sans proposition (C06-433).
  new RegExp(`\\b${DEFECT} (?:toujours |encore )?non (?:encore )?${FIXED}\\b`),
  new RegExp(
    `${NOT_SEEN}\\bn(?:e |')(?:s'|se )?(?:allume|allument|fonctionne|fonctionnent|ouvre|ouvrent|ferme|ferment|declenche|declenchent|demarre|demarrent) (?:pas|plus)\\b(?! (?:[a-z]+ ){0,3}intempestiv)`,
  ),
  // « Courroie usée à changer », « joint à remplacer » ; pas l'en-tête « Pièces à remplacer : » d'un formulaire (C06-437).
  new RegExp(
    `${NOT_SEEN}\\b(?!(?:pieces?|rien)\\b)[a-z]{3,},? a (?:changer|remplacer|reparer)\\b(?! ?[:=☐□]| (?:en|avant|le|tous|toutes|chaque|pour|si)\\b)`,
  ),
  new RegExp(`${NOT_SEEN}\\b(?:n'est|ne sont) (?:pas|plus) (?:fonctionnel(?:le)?s?|operationnel(?:le)?s?|en etat)\\b`),
  new RegExp(
    `${NOT_SEEN}\\babsence (?:de |d'|du |des )(?:plans?|consignes?|signalisations?|extincteurs?|liaisons?|protections?|registre|eclairages?|blocs?|detecteurs?|ventilation|affichages?|mise a la terre|coupe.feu|differentiel)\\b`,
  ),
  /(?<!\b(?:recherche|detection|controle|mesure|test|verification|protection|signalisation|aucun|sans|pas|en cas|si)\b[^.;\n]{0,20})\bdefauts? (?:de |d')(?:isolement|isolation|terre|etancheite|fonctionnement|serrage|fixation|raccordement|continuite|protection)\b/,
  // « Tarif HS : 45 € » : des heures supplémentaires, pas une panne ; « extincteur n° 2 HS » en est une (C06-442, C06-448).
  /(?<!\b(?:tarifs?|taux|heures?|majorations?|d'(?:oe|œ)uvre) )\bhs\b(?! factur| ?:? ?\d+(?:[.,]\d+)? ?(?:€|eur))|\bhors (?:service|d'usage)\b|\bmanquante?s?\b|\binaccessibles?\b|\bnon accessibles?\b|\bperimee?s?\b/,
];

/** « HS : 1,5 h » seul en tête de ligne : des heures. « Hotte HS : 2 h d'intervention » est une panne (C06-459). */
const HOURS_LINE = /^[ \t•*-]*hs ?[:=] ?\d+(?:[.,]\d+)? ?h(?:eures?)?\b/gim;

/**
 * Résultat écrit dans la case d'un tableau : « Extincteur n° 3   Non conforme », sans verbe ni deux-points (C06-476). La ligne
 * d'une légende porte aussi « Conforme », et celle d'un compte dit « nombre ».
 */
const CELL =
  /^(?!.*\b(?:nombre|nb|total|legende|colonnes?|cocher|cases?|si|tout|toute)\b).*[a-z0-9)] (?::? ?)non.?conformes?\.?$/;
/**
 * « Aucun élément non conforme », « 0 non conforme », « n'est pas non conforme » : la phrase d'un bon rapport. Loin du mot, la
 * négation parle d'autre chose : « Étage 0, porte non conforme », « Extincteur sans plombage non conforme » (C06-478).
 */
const THING =
  "(?:(?:elements?|appareils?|points?|equipements?|installations?|extincteurs?|conduits?|articles?|organes?|materiels?|blocs?|portes?|zones?|parties?|resultats?|constats?|items?|lignes?|cas)\\b)";
const CELL_DENIED = new RegExp(
  `^(?:[^a-z0-9]*|.*[;:] ?)(?:aucune?s?|pas|sans|zero|ni|0)\\b[^.;,]*non.?conforme|\\b(?:aucune?s?|pas|sans|zero|ni|0) (?:(?:de |d'|un |une )?${THING} (?:[a-z]+ )?)?(?:ni .*)?non.?conforme|\\bn(?:e |')(?:est|sont|a|ont|y a) `,
);
const COUNT = new RegExp(
  `\\b(?:nombre|nb|total) (?:total )?(?:de |d')?${DEFECT}(?: [a-z]+){0,2} ?:? ?[1-9]\\d{0,2}\\b(?! ?(?:/|[.,]\\d))`,
);
function cellFailed(raw: string): boolean {
  return raw.split(/\r?\n/).some((l) => {
    if (l.length > 160) return false;
    // « Extincteur 3   NC » : en capitales, en fin de ligne, sans légende « C / NC ».
    if (
      /[\p{L}\d)] +NC\.?$/u.test(l.trim()) &&
      !/(?:^|[\s/|,])C(?=[\s/|,:=]|$)|\b(?:SO|NA|N\/A|NV)\b|l[ée]gende|nombre|nb|total|^(?:points?|[ée]l[ée]ments?|articles?|[ée]carts?|items?|liste|colonne|observations?)$/iu.test(
        l.replace(/\s*NC\.?\s*$/, "").trim(),
      )
    )
      return true;
    let line = plain(l).trim();
    if (/(?<!\bnon[ -])\bconformes?\b/.test(line)) return false;
    for (const p of [...FORM, ...RULE, ...NOTHING]) line = line.replace(p, " ; ").trim();
    return CELL.test(line) && !CELL_DENIED.test(line);
  });
}

/** « non_conforme », « reserves », ou `null` si rien de tel n'est écrit. */
export function readResult(raw: string): Exclude<ResultCode, "conforme"> | null {
  // Le texte peut contenir des chiffres romains, des cases, des tirets longs : seuls les mots comptent.
  let text = plain(raw.replace(HOURS_LINE, " ; ")).replace(/[–—]/g, "-");
  if (
    boxFailed(text) ||
    badSide(text, "", "favorable", "defavorable") ||
    badSide(text, "", "satisfaisant", "(?:non.?|in)satisfaisant")
  )
    return "non_conforme";
  if (badSide(text, `\\b${DEFECT}(?: [a-z]+)? ?[:?]? ?`, "non", "oui")) return "reserves";
  for (const p of [...FORM, ...RULE, ...NOTHING]) text = text.replace(p, " ; ");
  if (FAILED.some((p) => p.test(text))) return "non_conforme";
  if (cellFailed(raw)) return "non_conforme";
  return COUNT.test(text) || NOTED.some((p) => p.test(text)) ? "reserves" : null;
}
