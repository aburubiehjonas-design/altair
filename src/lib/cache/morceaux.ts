import { jourParis } from "@/lib/format/date-heure";
import { addDays } from "@/lib/team/planning";

type Periode = { from: string; to: string };

/** Premier jour du mois en cours ; en début de mois, celui d'avant, pour ce qui arrive avec quelques jours de retard. */
export const debutDuCourant = (today = jourParis()) => `${addDays(today, -7).slice(0, 7)}-01`;

/**
 * Période en deux morceaux, passé et mois en cours (vitesse, tours 91 et 93). Une année gardée d'un bloc était relue en
 * entier à chaque vente ou pointage, alors que seul le jour a changé. À n'utiliser que pour une lecture rangée par jour,
 * dont les morceaux mis bout à bout donnent les mêmes lignes.
 */
export const morceaux = ({ from, to }: Periode, coupure = debutDuCourant()): Periode[] =>
  from < coupure && coupure <= to
    ? [
        { from, to: addDays(coupure, -1) },
        { from: coupure, to },
      ]
    : [{ from, to }];
