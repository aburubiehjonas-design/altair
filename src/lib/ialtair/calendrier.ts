/** « On est quel jour ? », « il reste combien de jours avant la fin du mois ? » : le calendrier, et non les ventes. */
import { addDaysIso, monthOf } from "@/lib/reports/period";
import { pluriel } from "@/lib/format/pluriel";
import { nbJours, nomJour } from "./periode";
import type { Definition } from "./savoir";

const JOUR =
  /^(?:on est|nous sommes|c est|quel jour (?:on est|sommes nous|est on))(?: (?:quel jour|le combien))?(?: aujourd hui)?$|^(?:c est |on est )?quel(?:le)? (?:jour|date) (?:on est |est on |sommes nous |c est |est il )?(?:aujourd hui)?$/;
const RESTE =
  /^(?:il (?:y a|reste) |reste |on a |y a t il )?(?:encore )?(?:combien de jours|combien il reste de jours) (?:(?:il )?(?:reste|restent|y a)(?: t il)? )?(?:encore )?(?:avant|jusqu a|d ici|dans|pour finir) (?:la fin (?:du |de )?)?(?:le |ce )?(mois|l annee|annee)$/;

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
  if (!reste) return null;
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
