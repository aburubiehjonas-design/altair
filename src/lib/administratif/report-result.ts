/**
 * Résultat écrit dans un rapport de contrôle (audit 360°, chantier 06, tour 223). Un rapport qui relève des défauts, déposé dans
 * Documents, était « À jour » au registre comme les autres. Seuls les défauts sont proposés, et la personne confirme : « conforme »
 * n'est jamais supposé, un rapport mal lu rassurerait à tort.
 */
import type { ResultCode } from "@/lib/admin/safety";
import { plain } from "./read-document";

const DEFECT = "(?:non.?conformites?|observations?|anomalies?|reserves?|defauts?|ecarts?|remarques?)";
/** « Aucune anomalie constatée », « observations : néant » : le contraire d'un défaut. */
const NOTHING = [
  new RegExp(
    `\\b(?:(?:aucune?s?|sans|pas de|absence de|ni|zero|0) |(?:pas|absence) d')(?:[a-z]+ ){0,2}${DEFECT}(?: ni (?:[a-z]+ )?${DEFECT})*(?: [a-z]+){0,2}`,
    "g",
  ),
  new RegExp(`\\b${DEFECT}(?: [a-z]+){0,2} ?[:=] ?(?:neant|aucune?s?|non(?!.?conform)|sans objet|ras|0)\\b`, "g"),
  /\bpas de non.?conforme/g,
  // « Réserves levées », « anomalies corrigées » : le défaut n'existe plus.
  new RegExp(
    `\\b(?:avec )?${DEFECT} (?:(?!etre |doivent |doit |devront |non |pas )[a-z]+ ){0,4}(?:levee?s?|corrigee?s?|reparee?s?|soldee?s?)\\b`,
    "g",
  ),
];
/** Légende ou cases d'un formulaire : « Conforme / Non conforme », « NC : non conforme ». Et la formule « sous réserve de ». */
const FORM = [
  /\bconformes?\b[^a-z0-9]{0,12}(?:ou )?[^a-z0-9]{0,6}(?:nc ?[:=] ?)?non.?conformes?\b/g,
  /\bnc ?[:=-] ?non.?conformes?\b/g,
  /\bsous (?:toute )?reserves? (?:de|du|des|d'|que|qu')/g,
];
const FAILED = [
  /\b(?:est|sont|jugee?s?|declaree?s?|resultat|conclusion|avis|installations?|equipements?|materiels?|hotte|conduits?|etat)(?: :)? (?:[a-z]+ )?non.?conformes?\b/,
  /\bne (?:sont|est|soit) (?:donc )?pas conformes?\b/,
  /\bavis (?:[a-z]+ )?defavorable\b/,
  /\bdanger grave\b|\bdanger immediat\b/,
  /\bpeu(?:t|vent) entrainer des risques d'(?:incendie|explosion)/,
];
const NOTED = [
  /\bavec (?:[a-z]+ )?reserves?\b/,
  /\breserves? (?:a lever|emises?|suivantes?|formulees?)\b/,
  /\b(?:non.?conformites?|observations?|anomalies?|defauts?|ecarts?) (?:[a-z]+ )?(?:constatee?s?|relevee?s?|detectee?s?|a lever|a corriger|suivantes?|signalee?s?)\b/,
  /\b(?:[1-9]\d?|une|deux|trois|quatre|cinq|plusieurs) (?:non.?conformites?|observations?|anomalies?|defauts?|reserves?)\b/,
  /\b(?:[1-9]\d?|une?|deux|trois|quatre|cinq|plusieurs) extincteurs? (?:[a-z]+ )?a (?:remplacer|reformer|recharger|reviser)\b/,
];

/** « non_conforme », « reserves », ou `null` si rien de tel n'est écrit. */
export function readResult(raw: string): Exclude<ResultCode, "conforme"> | null {
  // Le texte peut contenir des chiffres romains, des cases, des tirets longs : seuls les mots comptent.
  let text = plain(raw).replace(/[–—]/g, "-");
  for (const p of [...FORM, ...NOTHING]) text = text.replace(p, " ; ");
  if (FAILED.some((p) => p.test(text))) return "non_conforme";
  return NOTED.some((p) => p.test(text)) ? "reserves" : null;
}
