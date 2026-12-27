/** « On est quel jour ? », « il reste combien de jours avant la fin du mois ? » : le calendrier, et non les ventes. */
import { addDaysIso, monthOf } from "@/lib/reports/period";
import { pluriel } from "@/lib/format/pluriel";
import { lirePeriode, nbJours, nomJour, seulementPeriode } from "./periode";
import type { Definition } from "./savoir";

const JOUR =
  /^(?:on est|nous sommes|c est|quel jour (?:on est|sommes nous|est on))(?: (?:quel jour|le combien))?(?: aujourd hui)?$|^(?:c est |on est )?quel(?:le)? (?:jour|date) (?:on est |est on |sommes nous |c est |est il )?(?:aujourd hui)?$/;
const RESTE =
  /^(?:il (?:y a|reste) |reste |on a |y a t il )?(?:encore )?(?:combien de jours|combien il reste de jours) (?:(?:il )?(?:reste|restent|y a)(?: t il)? )?(?:encore )?(?:avant|jusqu a|d ici|dans|pour finir) (?:la fin (?:du |de )?)?(?:le |ce )?(mois|l annee|annee)$/;

/** « Combien de jours avant le 31 janvier ? », « dans combien de jours est Pâques ? », « Noël est dans combien de jours ? ». */
const AVANT_UNE_DATE = [
  /^(?:il (?:y a|reste) |reste |on a )?(?:encore )?(?:combien de (?:jours|temps)|combien il reste de jours) (?:(?:il )?(?:reste|y a)(?: t il)? )?(?:avant|jusqu a|jusqu au|d ici) (.+)$/,
  /^dans combien de (?:jours|temps) (?:est|c est|tombe|arrive) (.+)$/,
  /^(.+) (?:est|c est|tombe|arrive) dans combien de (?:jours|temps)$/,
];
const jourEcrit = (j: string) =>
  new Date(`${j}T12:00:00Z`)
    .toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })
    .replace(/^1 /, "1er ");

export function calendrierDemande(texte: string, today: string): Definition | null {
  if (JOUR.test(texte) && /(?<= |^)(?:jour|date|combien)(?= |$)/.test(texte))
    return {
      titre: "La date du jour",
      texte: `Nous sommes le ${nomJour(today)} ${jourEcrit(today)}.`,
    };
  const reste = RESTE.exec(texte);
  if (!reste) return compteARebours(texte, today);
  const fin = reste[1] === "mois" ? monthOf(today).to : `${today.slice(0, 4)}-12-31`;
  const jours = nbJours({ from: today, to: fin }) - 1;
  const quoi = reste[1] === "mois" ? "ce mois" : "cette année";
  return {
    titre: `Jours avant la fin ${reste[1] === "mois" ? "du mois" : "de l'année"}`,
    texte: jours
      ? `Il reste ${pluriel(jours, "jour")} après aujourd'hui pour finir ${quoi}, du ${addDaysIso(today, 1).split("-").reverse().join("/")} au ${fin.split("-").reverse().join("/")}.`
      : `Aujourd'hui est le dernier jour de ${quoi}.`,
  };
}

function compteARebours(texte: string, today: string): Definition | null {
  const dite = AVANT_UNE_DATE.map((re) => re.exec(texte)?.[1]).find(Boolean);
  // Seulement une date : « avant l'ouverture » ou « avant la paie » n'en est pas une.
  if (!dite || !seulementPeriode(dite)) return null;
  const p = lirePeriode(dite, today, true);
  if (!p || p.nature !== "jour" || p.entiere.from <= today) return null;
  const jour = p.entiere.from;
  const jours = nbJours({ from: today, to: jour }) - 1;
  return {
    titre: "Jours à attendre",
    texte: `${jours === 1 ? "C'est demain," : `Il y a ${pluriel(jours, "jour")} à attendre : c'est`} le ${nomJour(jour)} ${jourEcrit(jour)}. Aujourd'hui, nous sommes le ${jourEcrit(today)}.`,
  };
}
