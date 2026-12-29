/**
 * Résultat écrit dans un rapport de contrôle (audit 360°, chantier 06, tour 223). Un rapport qui relève des défauts, déposé dans
 * Documents, était « À jour » au registre comme les autres. Seuls les défauts sont proposés, et la personne confirme : « conforme »
 * n'est jamais supposé, un rapport mal lu rassurerait à tort.
 */
import type { ResultCode } from "@/lib/admin/safety";
import { plain } from "./read-document";

const DEFECT = "(?:non.?conformites?|observations?|anomalies?|reserves?|defauts?|ecarts?|remarques?)";
/** État d'un appareil : un défaut même quand le mot n'est pas écrit. */
const BROKEN = "(?:hors service|hors d'usage|manquante?s?|inaccessibles?|non accessibles?|perimee?s?|fuites?)";
const ANY = `(?:${DEFECT}|${BROKEN})`;
const FIXED = "(?:levee?s?|corrigee?s?|reparee?s?|soldee?s?)";
/** « Aucune anomalie constatée », « observations : néant » : le contraire d'un défaut. */
const NOTHING = [
  new RegExp(
    `\\b(?:(?:aucune?s?|sans|pas de|absence de|ni|zero|0) |(?:pas|absence) d')(?:[a-z]+ ){0,2}${ANY}(?: ni (?:[a-z]+ )?${ANY})*(?: [a-z]+){0,2}`,
    "g",
  ),
  new RegExp(`\\b${ANY}(?: [a-z]+){0,2} ?[:=] ?(?:neant|aucune?s?|non(?!.?conform)|sans objet|ras|0)\\b`, "g"),
  /\bpas de non.?conforme/g,
  // « Réserves levées », « anomalies corrigées » : le défaut n'existe plus.
  new RegExp(`\\b(?:avec )?${DEFECT} (?:(?!etre |doivent |doit |devront |non |pas )[a-z]+ ){0,4}${FIXED}\\b`, "g"),
];
/** Consigne imprimée sur tous les rapports : « En cas d'anomalie constatée, prévenir », « Toute anomalie doit être signalée ». */
const RULE = [
  new RegExp(
    `\\b(?:en cas (?:de |d')|si (?:une? |des |l'|la |le |les )?|toute? |chaque |eventuelles? )(?:[a-z]+ ){0,1}${ANY}(?: [a-z]+){0,3}`,
    "g",
  ),
  /\b(?:mise?|mettre|remise?) hors (?:service|d'usage)\b/g,
];
/** Légende ou cases d'un formulaire : « Conforme / Non conforme », « NC : non conforme ». Et la formule « sous réserve de ». */
const FORM = [
  /\bconformes?\b[^a-z0-9]{0,12}(?:ou )?[^a-z0-9]{0,6}(?:nc ?[:=] ?)?non.?conformes?\b/g,
  /\bnc ?[:=-] ?non.?conformes?\b/g,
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
const FAILED = [
  /\b(?:est|sont|jugee?s?|declaree?s?|resultat|conclusion|avis|installations?|equipements?|materiels?|hotte|conduits?|etat)(?: :)? (?:[a-z]+ )?non.?conformes?\b/,
  /\b(?:ne |n' ?)(?:sont|est|soit) (?:donc )?pas conformes?\b/,
  /\bavis (?:[a-z]+ )?defavorable\b/,
  /\bdanger grave\b|\bdanger immediat\b/,
  /\bpeu(?:t|vent) entrainer des risques d'(?:incendie|explosion)/,
];
const NOTED = [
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
  /\bhors (?:service|d'usage)\b|\bmanquante?s?\b|\binaccessibles?\b|\bnon accessibles?\b|\bperimee?s?\b/,
];

/** « non_conforme », « reserves », ou `null` si rien de tel n'est écrit. */
export function readResult(raw: string): Exclude<ResultCode, "conforme"> | null {
  // Le texte peut contenir des chiffres romains, des cases, des tirets longs : seuls les mots comptent.
  let text = plain(raw).replace(/[–—]/g, "-");
  if (boxFailed(text)) return "non_conforme";
  for (const p of [...FORM, ...RULE, ...NOTHING]) text = text.replace(p, " ; ");
  if (FAILED.some((p) => p.test(text))) return "non_conforme";
  return NOTED.some((p) => p.test(text)) ? "reserves" : null;
}
