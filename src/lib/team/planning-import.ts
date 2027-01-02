/** Phrases de l'import d'un planning (tour 253) : ce qui est laissé de côté, et pourquoi. Module pur. */
import { DAY_LABELS, shortDate } from "@/lib/team/planning";
import type { LaisseRaison } from "@/lib/services/team/planning-import";

const RAISONS: Record<LaisseRaison, string> = {
  inconnu: "Pas de fiche salarié dans ce restaurant",
  plusieurs: "Plusieurs salariés portent ce nom, écrivez aussi le nom de famille",
  passe: "Avant le 1er du mois en cours",
  loin: "Dans plus de deux ans, vérifiez l'année",
  clos: "Mois déjà clôturé",
  contrat: "Après la fin du contrat",
  absence: "Repos ou absence déjà au planning",
  deja: "Déjà au planning",
  occupe: "Un autre horaire à ces heures",
  ailleurs: "Prévu dans un autre restaurant à ces heures",
};

export const jourCourt = (d: string) =>
  `${DAY_LABELS[(new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7]!.slice(0, 3).toLowerCase()}. ${shortDate(d)}`;

export function lignesLaissees(laisses: readonly { raison: LaisseRaison; nom: string; date: string }[]): string[] {
  return (Object.keys(RAISONS) as LaisseRaison[]).flatMap((raison) => {
    const parNom = new Map<string, string[]>();
    for (const x of laisses) if (x.raison === raison) parNom.set(x.nom, [...(parNom.get(x.nom) ?? []), x.date]);
    if (!parNom.size) return [];
    const noms = [...parNom].map(
      ([nom, d]) => `${nom} (${d.length === 1 ? jourCourt(d[0]!) : `${d.length} horaires`})`,
    );
    const reste = noms.length - 8;
    return [
      `${RAISONS[raison]} : ${noms.slice(0, 8).join(", ")}${reste > 0 ? ` et ${reste} autre${reste > 1 ? "s" : ""}` : ""}.`,
    ];
  });
}
