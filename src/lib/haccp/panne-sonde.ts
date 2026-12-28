/**
 * Ce qu'une panne suivie par une sonde a duré, et jusqu'où la température est allée (appli HACCP, tour 173). L'écart ne disait
 * que la première mesure : pour garder ou jeter, il fallait relire des dizaines de lignes du registre.
 */
import { fmtDateTime } from "@/lib/format/date-heure";
import { formatTemperature } from "@/lib/haccp/rules";
import { dureeMinutes } from "@/lib/haccp/service-time";

export type PanneSonde = {
  /** Nombre de fois hors plage pendant l'écart. */
  fois: number;
  debut: Date;
  /** Première mesure revenue dans la plage ; null : la dernière mesure est encore hors plage. */
  retour: Date | null;
  /** Dernière mesure hors plage. */
  derniere: Date;
  /** Minutes hors plage, de mesure en mesure. */
  minutes: number;
  plusChaud: string | null;
  plusFroid: string | null;
  /** La sonde s'est tue pendant la panne : la durée comprend un trou. */
  trou: boolean;
  close: boolean;
};

/** Relevé hors plage fait à la main : le dernier relevé bon d'avant, et le premier bon d'après (tour 174). */
export type EntreDeuxReleves = {
  at: Date;
  avant: { at: Date; temperature: string } | null;
  apres: { at: Date; temperature: string } | null;
  close: boolean;
};

/** Le frigo a pu chauffer à tout moment depuis le dernier relevé bon : c'est la durée à retenir pour garder ou jeter. */
export function texteEntreDeuxReleves(x: EntreDeuxReleves): string {
  const minutes = x.avant ? Math.floor((x.at.getTime() - x.avant.at.getTime()) / 60_000) : 0;
  return [
    x.avant
      ? `Dernier relevé dans la plage : ${formatTemperature(x.avant.temperature)} le ${fmtDateTime(x.avant.at)}, ${dureeMinutes(minutes)} plus tôt.`
      : "Aucun relevé dans la plage avant celui-ci.",
    x.apres
      ? `Revenu à ${formatTemperature(x.apres.temperature)} le ${fmtDateTime(x.apres.at)}.`
      : x.close
        ? null
        : "Pas encore de relevé revenu dans la plage.",
  ]
    .filter(Boolean)
    .join(" ");
}

export function textePanne(p: PanneSonde): string {
  const total = dureeMinutes(p.minutes);
  const duree =
    p.fois > 1
      ? p.retour
        ? `${p.fois} fois hors plage du ${fmtDateTime(p.debut)} au ${fmtDateTime(p.retour)}, ${total} en tout.`
        : `${p.fois} fois hors plage depuis le ${fmtDateTime(p.debut)}, ${total} en tout ; pas revenu à la dernière mesure, le ${fmtDateTime(p.derniere)}.`
      : p.retour
        ? `Hors plage du ${fmtDateTime(p.debut)} au ${fmtDateTime(p.retour)}, soit ${total}.`
        : p.minutes
          ? `${p.close ? "Hors plage" : "Toujours hors plage :"} du ${fmtDateTime(p.debut)} à la dernière mesure, le ${fmtDateTime(p.derniere)}, soit ${total}.`
          : `Hors plage le ${fmtDateTime(p.debut)}, pas encore d'autre mesure.`;
  return [
    duree,
    p.plusChaud === null ? null : `Au plus chaud : ${formatTemperature(p.plusChaud)}.`,
    p.plusFroid === null ? null : `Au plus froid : ${formatTemperature(p.plusFroid)}.`,
    p.trou ? "La sonde n'a rien envoyé pendant une partie de ce temps." : null,
  ]
    .filter(Boolean)
    .join(" ");
}
